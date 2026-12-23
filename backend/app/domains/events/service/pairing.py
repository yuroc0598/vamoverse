from __future__ import annotations

import base64
import secrets
from typing import TYPE_CHECKING, Literal

from app.core import settings
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.events.repo.pairing import (
    DRAW_EXISTS,
    ENTRY_FOR_CODE,
    PAIR_ROW,
    PAIR_SET,
    PAIR_WAITING_CLEAR,
    PAIR_WAITING_GET,
    UNPAIR_SET,
)
from app.domains.events.service.draws import walkover_for
from app.domains.events.service.links import registration_path
from app.domains.notifications.service.outbox import enqueue

if TYPE_CHECKING:
    from app.domains.events.types import PairLink, PairRow

PAIRABLE = frozenset({"held", "confirmed"})


async def pair_row(t: Db, registration_id: str) -> PairRow | None:
    return await maybe_one(t, PAIR_ROW, [registration_id])


async def draw_exists(t: Db, option_id: str) -> bool:
    return bool(await maybe_one(t, DRAW_EXISTS, [option_id]))


def new_partner_code() -> str:
    return base64.urlsafe_b64encode(secrets.token_bytes(6)).rstrip(b"=").decode()


def partner_link_for(r: PairLink) -> str | None:
    if not r.get("partnerInviteCode") or r.get("partnerRegistrationId") or r.get("status") not in PAIRABLE:
        return None
    return f"{settings.app_url()}/e/{r['eventId']}?option={r['optionId']}&partner={r['partnerInviteCode']}"


async def entry_for_code(t: Db, option_id: str, code: str) -> str:
    row = await maybe_one(t, ENTRY_FOR_CODE, [code, option_id])
    if row is None or row["status"] not in PAIRABLE:
        raise fail.bad_request(
            "That partner link isn’t valid any more. Ask your partner for a new one, or sign up as looking for a partner.", {"reason": "partner_invalid"}
        )
    if row["partnerId"]:
        raise fail.conflict("Your partner already has a partner in this division.", {"reason": "partner_taken"})
    return row["id"]


async def pair_registrations(t: Db, a_id: str, b_id: str, by: Literal["link", "host"]) -> None:
    if a_id == b_id:
        raise fail.bad_request("Pick two different players.", {"reason": "pair_invalid"})
    a = await pair_row(t, a_id)
    b = await pair_row(t, b_id)
    if a is None or b is None:
        raise fail.not_found("Sign-up")
    if a["optionId"] != b["optionId"] or a["format"] != "doubles":
        raise fail.bad_request("Partners have to be in the same doubles division.", {"reason": "pair_invalid"})
    if a["playerId"] and a["playerId"] == b["playerId"]:
        raise fail.bad_request("Pick two different players.", {"reason": "pair_invalid"})
    if a["status"] not in PAIRABLE or b["status"] not in PAIRABLE:
        raise fail.conflict("Both players need a spot (not the waitlist) to pair.", {"reason": "pair_invalid"})
    if a["partnerId"] or b["partnerId"]:
        raise fail.conflict("Unpair them first; one of them already has a partner.", {"reason": "partner_taken"})
    if await draw_exists(t, a["optionId"]):
        raise fail.conflict("The draw is made, so pairs are set.", {"reason": "draw_made"})
    await t.query(PAIR_SET, [a["id"], b["id"]])
    await t.query(PAIR_SET, [b["id"], a["id"]])
    for me, other in ((a, b), (b, a)):
        if by == "link" and me["id"] == b_id and me["bookedBy"] == other["bookedBy"]:
            continue
        await enqueue(
            t,
            {
                "userId": me["bookedBy"],
                "kind": "event.paired",
                "title": f"Partners: {me['playerName']} & {other['playerName']}",
                "body": f"{me['eventTitle']} · {me['optionLabel']}.",
                "link": registration_path(me["id"]),
                "dedupeKey": f"event.paired:{me['id']}:{other['id']}",
            },
        )


async def pair_waiting_partner(t: Db, registration_id: str) -> bool:
    row = await maybe_one(t, PAIR_WAITING_GET, [registration_id])
    if not row or not row["partnerId"] or row["status"] not in PAIRABLE:
        return False
    await t.query(PAIR_WAITING_CLEAR, [registration_id])
    partner = await pair_row(t, row["partnerId"])
    if (
        partner is None
        or partner["partnerId"]
        or partner["status"] not in PAIRABLE
        or partner["optionId"] != row["optionId"]
        or await draw_exists(t, row["optionId"])
    ):
        return False
    await pair_registrations(t, partner["id"], registration_id, "link")
    return True


async def unpair_registration(t: Db, registration_id: str, *, notify: bool, leaving: bool | None = None) -> None:
    row = await pair_row(t, registration_id)
    if row is None:
        raise fail.not_found("Sign-up")
    if not row["partnerId"]:
        if not leaving:
            raise fail.conflict("This player has no partner.", {"reason": "not_paired"})
        return
    if await draw_exists(t, row["optionId"]):
        raise fail.conflict("The draw is made, so pairs are set.", {"reason": "draw_made"})
    partner = await pair_row(t, row["partnerId"])
    assert partner is not None
    await t.query(UNPAIR_SET, [[row["id"], partner["id"]]])
    if notify:
        targets = ((partner, row),) if leaving else ((row, partner), (partner, row))
        for me, other in targets:
            await enqueue(
                t,
                {
                    "userId": me["bookedBy"],
                    "kind": "event.paired",
                    "title": f"{me['playerName']} needs a new partner",
                    "body": f"{other['playerName']} is no longer {me['playerName']}’s partner in {me['eventTitle']} · {me['optionLabel']}.",
                    "link": registration_path(me["id"]),
                    "dedupeKey": None,
                },
            )


async def on_entry_closing(t: Db, registration_id: str) -> None:
    row = await pair_row(t, registration_id)
    if row is None or not row["format"]:
        return
    if await draw_exists(t, row["optionId"]):
        if row["seed"] is not None:
            await walkover_for(t, row["id"])
        return
    if row["partnerId"]:
        await unpair_registration(t, registration_id, notify=True, leaving=True)
