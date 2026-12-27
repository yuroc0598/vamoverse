from __future__ import annotations

import re
from datetime import datetime
from typing import TYPE_CHECKING

from app.core import clock
from app.core import text as textlib
from app.core.db import Db, maybe_one, tx, update_row
from app.core.errors import fail, is_unique_violation
from app.core.ids import new_id
from app.core.unset import UNSET
from app.domains.accounts.repo import accounts as repo
from app.domains.accounts.repo import deletion_proof as deletion_repo
from app.domains.accounts.repo import password_step_up as shared_repo
from app.domains.accounts.service.chat_boundary import chat_boundary_matches
from app.domains.accounts.service.contact import normalize_email, normalize_phone
from app.domains.accounts.service.delete_rows import (
    booking_title,
    cancel_booking_detail,
    cancel_booking_title,
    cancel_group_detail,
    cancel_group_title,
    cancel_reg_title,
    forget_calendars,
    reg_title,
    settle_detail,
)
from app.domains.accounts.service.deletion_secrets import PROOF_SHAPE, proof_expired, proof_hash_of, proof_invalid, session_of
from app.domains.accounts.service.levels import save_own_level
from app.domains.accounts.service.passwords import same_secret
from app.domains.accounts.service.players import forget_players_in_bookings, rename_player
from app.domains.accounts.service.sessions import revoke_user_sessions
from app.domains.accounts.service.setup_state import setup_step
from app.domains.accounts.service.usernames import set_username
from app.domains.bookings.service.status import UNSETTLED_NOTE
from app.domains.chat.service import adult_group_lifecycle as adult_groups
from app.domains.connector.mcp.oauth.users import delete_oauth_account_data
from app.domains.events.service.hosts import attach_pending_invites
from app.shared.phone import format_phone
from app.shared.wording import ERROR_REASONS, ME_TABS_COPY

if TYPE_CHECKING:
    from app.domains.accounts.family_schemas import Level
    from app.domains.accounts.inputs import LevelInput
    from app.domains.accounts.schemas import AccountChanges
    from app.domains.accounts.types import AccountDetails, Actor, DeleteBlockerRow, DeleteBlockers, Identity

ABOUT_ME_MAX = 500

_CONTROLS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_DELETION_TABLES = (
    "assistant_messages",
    "assistant_pending_actions",
    "notifications",
    "payment_methods",
    "devices",
    "calendar_feeds",
    "todo_done",
    "support_messages",
    "api_requests",
)


def _fallback_name(identity: Identity) -> str:
    name = textlib.trim(identity.get("name") or "")
    if name:
        return name
    email = identity.get("email") or ""
    if email:
        return email.split("@")[0]
    return repo.NO_NAME


async def _insert_user(db: Db, identity: Identity) -> None:
    name = textlib.cut(_fallback_name(identity), 0, 80)
    try:
        await db.query(repo.INSERT_USER, [identity["id"], normalize_email(identity.get("email")), normalize_phone(identity.get("phone")), name])
    except Exception as error:
        if is_unique_violation(error):
            raise fail.conflict(
                "This email or phone is already used by another account. Sign in with your mobile number instead.", {"reason": "identity_conflict"}
            ) from error
        raise
    await db.query(repo.INSERT_PLAYER, [new_id("ply"), identity["id"], name])


async def load_actor(db: Db, user_id: str) -> Actor | None:
    return await maybe_one(db, repo.ACTOR_SQL, [user_id])


async def ensure_actor(db: Db, identity: Identity) -> Actor:
    existing = await load_actor(db, identity["id"])
    phone = identity.get("phone")
    if existing:
        if identity.get("phoneConfirmed") and phone and not existing["phoneVerified"] and (await _stamp_phone_sign_in(db, identity["id"], phone)):
            created = await load_actor(db, identity["id"])
            assert created is not None
            return created
        return existing
    await _insert_user(db, identity)
    if identity.get("phoneConfirmed") and phone:
        await _stamp_phone_sign_in(db, identity["id"], phone)
    if identity.get("email"):
        await attach_pending_invites(db, identity["id"])
    created = await load_actor(db, identity["id"])
    if created is None:
        raise RuntimeError("Account creation failed")
    return created


async def _stamp_phone_sign_in(db: Db, user_id: str, raw_phone: str) -> bool:
    phone = normalize_phone(raw_phone)
    owner = await maybe_one(db, repo.VERIFIED_OWNER, [phone, user_id])
    if owner:
        return False
    await db.query(repo.RELEASE_UNVERIFIED, [phone, user_id])
    rows = await db.query(repo.STAMP_PHONE, [user_id, phone])
    if rows:
        await attach_pending_invites(db, user_id)
    return len(rows) > 0


async def set_email(db: Db, user_id: str, email: str | None) -> None:
    try:
        await db.query(repo.SET_EMAIL, [user_id, normalize_email(email)])
    except Exception as error:
        if is_unique_violation(error):
            raise fail.conflict("Another account already uses that email.", {"reason": "email_taken", "field": "email"}) from error
        raise


async def set_show_name_in_new_groups(db: Db, actor: Actor, show: bool) -> None:
    row = await maybe_one(db, repo.SHOW_NAME_GUARD, [actor["userId"]])
    if row is None:
        raise fail.not_found("Account")
    if show and not row["adult"]:
        raise fail.forbidden(ERROR_REASONS["setup_required"], {"reason": "setup_required"})
    await db.query(repo.SET_SHOW_NAME, [actor["userId"], show])


def _well_formed(value: str) -> bool:
    try:
        value.encode("utf-16", "strict")
    except UnicodeEncodeError:
        return False
    return True


def normalize_about_me(raw: str | None) -> str | None:
    if raw is None:
        return None
    cleaned = raw.replace("\r\n", "\n").replace("\r", "\n")
    cleaned = textlib.trim(cleaned)
    if not cleaned:
        return None
    if not _well_formed(cleaned) or _CONTROLS.search(cleaned):
        raise fail.bad_request(ERROR_REASONS["about_me_invalid"], {"reason": "about_me_invalid", "field": "aboutMe"})
    if len(cleaned) > ABOUT_ME_MAX:
        raise fail.bad_request(ERROR_REASONS["about_me_too_long"], {"reason": "about_me_too_long", "field": "aboutMe", "max": ABOUT_ME_MAX})
    return cleaned


async def get_account(db: Db, user_id: str) -> AccountDetails:
    row = await maybe_one(db, repo.GET_ACCOUNT, [user_id])
    if row is None:
        raise fail.not_found("Account")
    has_email = bool(row["email"])
    return {
        "timezone": row["timezone"],
        "displayName": row["displayName"],
        "email": row["email"],
        "phone": row["phone"],
        "phoneText": format_phone(row["phone"]),
        "phoneVerified": row["phoneVerified"],
        "phoneVerifiedAt": row["phoneVerifiedAt"],
        "notifyEmail": row["notifyEmail"],
        "notifySms": row["notifySms"],
        "notifyPush": row["notifyPush"],
        "username": row["username"],
        "findVisibility": row["findVisibility"],
        "showNameInNewGroups": row["showNameInNewGroups"],
        "city": row["city"],
        "aboutMe": row["aboutMe"],
        "photoUrl": row["photoUrl"],
        "playerId": row["playerId"],
        "emailNotifications": {"available": has_email, "on": has_email and row["notifyEmail"], "hint": None if has_email else ME_TABS_COPY["emailHint"]},
    }


_DELETION_BLOCKERS = {
    "booking": lambda: f"Cancel your upcoming bookings first. {UNSETTLED_NOTE}",
    "teaching": lambda: f"Cancel your upcoming booked lessons first so your players are told and refunded. {UNSETTLED_NOTE}",
    "charging": lambda: "A card payment is going through. Try again in a few minutes.",
    "owing": lambda: "Pay what’s left first: pay from the booking, or ask your coach to mark it paid or drop the charge.",
    "hosting": lambda: "Cancel the camps and tournaments you organize first, so everyone signed up is told and refunded.",
}


async def _deletion_blocker_reasons(t: Db, user_id: str, now: datetime) -> list[str]:
    return [row["reason"] for row in await t.query(repo.DELETION_BLOCKER, [user_id, now])]


async def _blocker_lists(t: Db, user_id: str, now: datetime) -> tuple[list[DeleteBlockerRow], list[DeleteBlockerRow]]:
    to_cancel: list[DeleteBlockerRow] = []
    to_settle: list[DeleteBlockerRow] = []
    taught: dict[str, list[dict]] = {}
    for row in await t.query(repo.DELETE_BLOCKER_BOOKINGS, [user_id, now]):
        mine = row["side"] == "mine"
        detail = settle_detail(row, mine)
        if detail is not None:
            to_settle.append({"id": row["bookingId"], "title": booking_title(row, mine), "detail": detail, "path": "/money"})
        elif mine:
            to_cancel.append(
                {
                    "id": row["bookingId"],
                    "title": cancel_booking_title(row),
                    "detail": cancel_booking_detail(row),
                    "path": f"/sessions/detail?side=play&session={row['sessionId']}&booking={row['bookingId']}",
                }
            )
        else:
            taught.setdefault(row["sessionId"], []).append(row)
    for session_id, rows in taught.items():
        to_cancel.append(
            {
                "id": session_id,
                "title": cancel_group_title(rows),
                "detail": cancel_group_detail(rows),
                "path": f"/sessions/detail?side=offer&session={session_id}",
            }
        )
    hosted: dict[str, list[dict]] = {}
    for row in await t.query(repo.DELETE_BLOCKER_REGISTRATIONS, [user_id, now]):
        mine = row["side"] == "mine"
        detail = settle_detail(row, mine)
        if detail is not None:
            to_settle.append({"id": row["registrationId"], "title": reg_title(row, mine), "detail": detail, "path": "/money"})
        elif mine:
            to_cancel.append(
                {
                    "id": row["registrationId"],
                    "title": cancel_reg_title(row),
                    "detail": cancel_booking_detail(row),
                    "path": f"/events/{row['eventId']}",
                }
            )
        else:
            hosted.setdefault(row["eventId"], []).append(row)
    for event_id, rows in hosted.items():
        to_cancel.append({"id": event_id, "title": cancel_reg_title(rows[0]), "detail": cancel_group_detail(rows), "path": f"/events/{event_id}"})
    return to_cancel, to_settle


async def delete_blockers(db: Db, user_id: str) -> DeleteBlockers:
    now = clock.business_now()
    to_cancel, to_settle = await _blocker_lists(db, user_id, now)
    kids = [row["name"] for row in await db.query(repo.DELETE_BLOCKER_KIDS, [user_id])]
    return {"toCancel": to_cancel, "toSettle": to_settle, "canDelete": not to_cancel and not to_settle, "children": kids}


async def _deletion_refusal(t: Db, user_id: str, to_settle: list[DeleteBlockerRow], now: datetime) -> str | None:
    reasons = await _deletion_blocker_reasons(t, user_id, now)
    if reasons:
        return _DELETION_BLOCKERS[reasons[0]]()
    if to_settle:
        return _DELETION_BLOCKERS["owing"]()
    return _DELETION_BLOCKERS["booking"]()


async def consume_deletion_proof(t: Db, user_id: str, session_id: str | None, proof: str | None) -> None:
    session_id = session_of(session_id)
    if not PROOF_SHAPE.match(proof or ""):
        raise proof_invalid()
    given = proof_hash_of(user_id, proof or "")
    row = await maybe_one(t, deletion_repo.LOAD_PROOF, [user_id])
    if row is None or not row["proofHash"] or not same_secret(row["proofHash"], given) or row["sessionId"] != session_id:
        raise proof_invalid()
    if row["state"] != "proven":
        raise proof_invalid()
    if clock.ms(row["expiresAt"]) <= clock.ms(clock.now()):
        raise proof_expired()
    if not await maybe_one(t, shared_repo.LIVE_SESSION, [session_id]):
        raise proof_invalid()
    await t.query(deletion_repo.MARK_USED, [user_id])


async def delete_account(_db: Db, actor: Actor, session_id: str | None = None, proof: str | None = None) -> None:
    try:
        async with tx() as t:
            await adult_groups.acquire_stripes(t, [actor["userId"]], "exclusive", {"budgetMs": adult_groups.deletion_budget_ms(), "reason": "deletion_busy"})
            await t.query(repo.LOCK_PROVIDER_SESSIONS, [actor["userId"]])
            now = clock.business_now()
            to_cancel, to_settle = await _blocker_lists(t, actor["userId"], now)
            if to_cancel or to_settle:
                refusal = await _deletion_refusal(t, actor["userId"], to_settle, now)
                assert refusal is not None
                raise fail.conflict(refusal)
            await consume_deletion_proof(t, actor["userId"], session_id, proof)
            players = await t.query(repo.PLAYERS_OF_USER, [actor["userId"]])
            await forget_players_in_bookings(t, [p["id"] for p in players])
            await t.query(repo.DELETE_OWN_PLAYERS, [actor["userId"]])
            await t.query(repo.DELETE_PHOTOS, [actor["userId"]])
            await t.query(repo.NULL_PLAYER_AVATARS, [actor["userId"]])
            await adult_groups.settle_deleted_member(t, actor["userId"], await adult_groups.locked_adult_groups(t, actor["userId"]))
            await t.query(repo.DELETE_CONVERSATION_MEMBERS, [actor["userId"]])
            await t.query(repo.REMOVE_COHOST, [actor["userId"]])
            await t.query(repo.PRUNE_EMAIL_PHONE_INVITES, [actor["userId"]])
            for table in _DELETION_TABLES:
                await t.query(repo.delete_from(table), [actor["userId"]])
            await t.query(repo.DELETE_LESSON_NOTES, [actor["userId"]])
            await t.query(repo.DELETE_PHONE_CHALLENGES, [actor["userId"]])
            await t.query(repo.DELETE_PASSWORD_PROOFS, [actor["userId"]])
            await t.query(repo.DELETE_PHONE_NOTICES, [actor["userId"]])
            await t.query(repo.ARCHIVE_OFFERINGS, [actor["userId"]])
            await t.query(repo.CANCEL_FUTURE_SESSIONS, [actor["userId"], clock.business_now()])
            await t.query(repo.CANCEL_PAYMENTS, [actor["userId"]])
            await t.query(repo.WAIVE_CLAIMS, [actor["userId"]])
            await t.query(repo.DELETE_CERTIFICATIONS, [actor["userId"]])
            await t.query(repo.UNLIST_PROVIDER, [actor["userId"]])
            await t.query(repo.TOMBSTONE_PLAYERS, [actor["userId"]])
            await t.query(repo.TOMBSTONE_USER, [actor["userId"]])
            await t.query(repo.DELETE_PROVIDER_FEEDS, [actor["userId"]])
            await delete_oauth_account_data(t, actor["userId"])
            await revoke_user_sessions(t, actor["userId"])
    except Exception as error:
        if adult_groups.is_rolled_back(error):
            raise adult_groups.busy("deletion_busy") from error
        raise
    await forget_calendars(actor["userId"])


async def find_user_id_by_contact(db: Db, contact: dict[str, str | None] | None = None) -> str | None:
    given = contact or {}
    email = normalize_email(given.get("email"))
    phone = normalize_phone(given.get("phone"))
    if not email and not phone:
        return None
    row = await maybe_one(db, repo.FIND_BY_CONTACT, [email, phone])
    return row["id"] if row else None


async def update_account(db: Db, actor: Actor, auth_kind: str | None, auth_session_key: str | None, page_session: str | None, patch: AccountChanges) -> Actor:
    given = patch.given()
    about_me = normalize_about_me(patch.about_me) if "aboutMe" in given else UNSET
    if (
        "showNameInNewGroups" in given
        and patch.show_name_in_new_groups is not None
        and auth_kind == "web"
        and not (auth_session_key and chat_boundary_matches(auth_session_key, page_session))
    ):
        raise fail.unauthorized(ERROR_REASONS["session_expired"], {"reason": "session_changed"})
    async with tx() as t:
        if "email" in given:
            await set_email(t, actor["userId"], patch.email)
        if patch.notify_email:
            email_row = await maybe_one(t, repo.EMAIL_OF, [actor["userId"]])
            if not email_row or not email_row["email"]:
                raise fail.bad_request(ME_TABS_COPY["emailRequired"], {"reason": "email_required", "field": "email"})
        await update_row(
            t,
            "users",
            actor["userId"],
            {
                "notify_email": patch.notify_email if "notifyEmail" in given else UNSET,
                "notify_sms": patch.notify_sms if "notifySms" in given else UNSET,
                "notify_push": patch.notify_push if "notifyPush" in given else UNSET,
                "timezone": patch.timezone if "timezone" in given else UNSET,
                "find_visibility": patch.find_visibility if "findVisibility" in given else UNSET,
                "city": patch.city if "city" in given else UNSET,
                "about_me": about_me,
            },
        )
        if "showNameInNewGroups" in given and patch.show_name_in_new_groups is not None:
            await set_show_name_in_new_groups(t, actor, patch.show_name_in_new_groups)
        if "aboutMe" in given:
            await t.query(repo.MIRROR_BIO, [actor["userId"], about_me])
        if patch.username:
            await set_username(t, actor["userId"], patch.username)
        if patch.display_name:
            await rename_player(t, actor["playerId"], patch.display_name)
    fresh = await load_actor(db, actor["userId"])
    assert fresh is not None
    return fresh


async def set_account_level(db: Db, actor: Actor, plays_tennis: bool, level: LevelInput | Level | None) -> Actor:
    if not plays_tennis and not actor["canSkipLevel"]:
        raise fail.bad_request("You’ve booked as a player before, so add your rating or level.", {"reason": "cannot_skip_level"})
    async with tx() as t:
        await save_own_level(t, actor, plays_tennis, level)
        if actor["setupOpen"] and await setup_step(t, actor["userId"]) is None:
            await t.query(repo.CLOSE_SETUP, [actor["userId"]])
    fresh = await load_actor(db, actor["userId"])
    assert fresh is not None
    return fresh
